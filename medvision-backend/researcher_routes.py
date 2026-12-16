import csv
import io
import logging
import math
import re
import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from jose import JWTError, jwt
from pydantic import BaseModel, Field

from auth_utils import account_is_active, authorized_roles, is_configured_admin
from patient_routes import (
    ALLOWED_CATEGORIES,
    ALLOWED_CLASSES,
    PasswordUpdate,
    bearer_scheme,
    claim_analysis_operation,
    get_collections,
    private_file,
    private_file_path,
    release_analysis_operation,
    require_user,
    require_researcher,
    validate_and_sanitize_avatar,
    validate_and_sanitize_image,
    write_private_file,
)


router = APIRouter()
logger = logging.getLogger("medvision.researcher_api")
CASE_NAMESPACE = uuid.UUID("c92e49b4-9cb8-4fc7-8cb9-40973fd7d65e")
CASE_ID_PATTERN = re.compile(r"^(?:[a-f0-9]{32}|MV-RES-[A-F0-9]{12})$")
RESEARCH_IMAGE_PATTERN = re.compile(r"^[a-f0-9]{32}\.(?:png|jpg|webp)$")


def _predicted_class(analysis: dict) -> Optional[str]:
    value = analysis.get("predicted_class")
    return value if isinstance(value, str) and value in ALLOWED_CLASSES else None


def _confidence(analysis: dict) -> Optional[float]:
    value = analysis.get("confidence")
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and 0 <= value <= 100:
        return float(value)
    return None


class ResearcherProfileUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    institution: Optional[str] = Field(default=None, max_length=160)
    interests: Optional[list[str]] = Field(default=None, max_length=20)


class ResearcherSettingsUpdate(BaseModel):
    research_updates: Optional[bool] = None
    compact_tables: Optional[bool] = None


class SavedCaseRequest(BaseModel):
    case_id: str = Field(pattern=r"^(?:[a-f0-9]{32}|MV-RES-[A-F0-9]{12})$")


class CompareCasesRequest(BaseModel):
    case_ids: list[str] = Field(min_length=2, max_length=4)


def _case_id(analysis_id: str) -> str:
    return uuid.uuid5(CASE_NAMESPACE, analysis_id).hex


def _date_only(value):
    return value.date().isoformat() if isinstance(value, datetime) else None


def _added_sort_key(case: dict) -> datetime:
    value = case["summary"].get("added_at")
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        try:
            return datetime.combine(date.fromisoformat(value), datetime.min.time(), timezone.utc)
        except ValueError:
            pass
    return datetime.min.replace(tzinfo=timezone.utc)


def _valid_research_image(request: Request, key: Optional[str]) -> bool:
    if not key or not RESEARCH_IMAGE_PATTERN.fullmatch(key):
        return False
    try:
        private_file(request, key)
    except HTTPException:
        return False
    return True


def _case_summary(consent: dict, analysis: dict, upload: dict) -> dict:
    image_details = upload.get("image_details") or {}
    safe_details = {
        key: image_details[key]
        for key in ("width", "height")
        if isinstance(image_details, dict) and isinstance(image_details.get(key), int) and not isinstance(image_details.get(key), bool)
    }
    scan_date = consent.get("research_scan_date")
    if isinstance(scan_date, datetime):
        scan_date = scan_date.date().isoformat()
    elif isinstance(scan_date, date):
        scan_date = scan_date.isoformat()
    elif isinstance(scan_date, str):
        try:
            scan_date = date.fromisoformat(scan_date).isoformat()
        except ValueError:
            scan_date = None
    else:
        scan_date = None

    predicted_class = _predicted_class(analysis)
    return {
        "case_id": _case_id(analysis["analysis_id"]),
        "added_at": _date_only(analysis.get("created_at")),
        "scan_date": scan_date,
        "image_type": "Brain MRI image",
        "scan_information": safe_details,
        "predicted_class": predicted_class,
        "confidence": _confidence(analysis),
        "report_available": True,
        "eligibility_status": "eligible",
        "image_url": f"/researcher/cases/{_case_id(analysis['analysis_id'])}/image",
    }


def _staged_case_summary(record: dict) -> dict:
    metadata = record.get("permitted_scan_metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    safe_details = {
        key: metadata[key]
        for key in ("width", "height")
        if isinstance(metadata.get(key), int) and not isinstance(metadata.get(key), bool)
    }
    categories = record.get("permitted_data_categories")
    categories = categories if isinstance(categories, list) else []
    scan_date = metadata.get("scan_date") if "scan_date" in categories else None
    try:
        scan_date = date.fromisoformat(scan_date).isoformat() if isinstance(scan_date, str) else None
    except ValueError:
        scan_date = None
    return {
        "case_id": record["research_case_id"],
        "added_at": _date_only(record.get("created_at")),
        "scan_date": scan_date,
        "image_type": "Brain MRI image",
        "scan_information": safe_details,
        "predicted_class": (
            record.get("predicted_category")
            if isinstance(record.get("predicted_category"), str)
            and record.get("predicted_category") in ALLOWED_CLASSES
            else None
        ),
        "confidence": _confidence({"confidence": record.get("confidence_score")}),
        "report_available": isinstance(record.get("deidentified_report"), dict),
        "eligibility_status": "eligible",
        "image_url": f"/researcher/cases/{record['research_case_id']}/image",
    }


def _disable_cache(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


def require_data_reviewer(request: Request, user=Depends(require_user)):
    admin_email = getattr(request.app.state, "admin_email", None)
    if not isinstance(admin_email, str) or not admin_email.strip():
        raise HTTPException(status_code=503, detail="Research de-identification review is not configured.")
    if not is_configured_admin(user, admin_email):
        raise HTTPException(status_code=403, detail="Configured administrator access is required.")
    return user


def _pending_review_case(request: Request, db, case_id: str, session=None) -> Optional[dict]:
    if not CASE_ID_PATTERN.fullmatch(case_id or ""):
        return None

    record = db.research_dataset.find_one(
        {
            "research_case_id": case_id,
            "status": "pending_review",
            "deidentification_status": "pending_review",
            "research_eligible": False,
        },
        session=session,
    )
    if not record:
        return None

    mapping = db.research_case_mappings.find_one({"research_case_id": case_id}, session=session)
    if (
        not mapping
        or not isinstance(mapping.get("patient_id"), ObjectId)
        or not isinstance(mapping.get("analysis_id"), str)
    ):
        return None

    patient_id = mapping["patient_id"]
    analysis_id = mapping["analysis_id"]
    consent = db.research_consents.find_one(
        {"_id": analysis_id, "patient_id": patient_id},
        session=session,
    )
    permitted_categories = consent.get("permitted_data_categories") if consent else None
    if (
        not consent
        or consent.get("consent") is not True
        or consent.get("status") != "active"
        or consent.get("consent_withdrawn") is True
        or consent.get("research_case_id") != case_id
        or not isinstance(permitted_categories, list)
        or not {"mri_image", "ai_analysis_report"}.issubset(permitted_categories)
    ):
        return None

    patient = db.users.find_one({"_id": patient_id, "email_verified": True}, session=session)
    if not patient or not account_is_active(patient) or "patient" not in authorized_roles(patient):
        return None

    analysis = db.analysis_results.find_one(
        {"_id": analysis_id, "patient_id": patient_id, "status": "completed"},
        session=session,
    )
    upload = db.mri_uploads.find_one(
        {"_id": analysis_id, "patient_id": patient_id, "status": "completed"},
        session=session,
    )
    staged_key = record.get("staged_image_storage_key")
    if (
        not analysis
        or not upload
        or upload.get("storage_key") == staged_key
        or not _valid_research_image(request, staged_key)
    ):
        return None

    return {
        "record": record,
        "mapping": mapping,
        "consent": consent,
        "patient": patient,
        "analysis": analysis,
        "upload": upload,
        "image_key": staged_key,
    }


def _pending_review_cases(request: Request, db) -> list[dict]:
    cases = []
    records = db.research_dataset.find({
        "status": "pending_review",
        "deidentification_status": "pending_review",
        "research_eligible": False,
    })
    for record in records:
        case_id = record.get("research_case_id")
        if not isinstance(case_id, str):
            continue
        case = _pending_review_case(request, db, case_id)
        if case:
            cases.append(case)

    def created_at(case):
        value = case["record"].get("created_at")
        if not isinstance(value, datetime):
            return datetime.min.replace(tzinfo=timezone.utc)
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)

    cases.sort(key=created_at, reverse=True)
    return cases


@router.get("/admin/research-review")
def list_pending_research_reviews(
    request: Request,
    response: Response,
    user=Depends(require_data_reviewer),
):
    _disable_cache(response)
    db = get_collections(request)
    cases = _pending_review_cases(request, db)
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "research_deidentification.queue_viewed",
        "resource_id": None,
        "details": {"returned_count": len(cases)},
        "created_at": datetime.now(timezone.utc),
    })
    return {
        "items": [
            {
                "case_id": case["record"]["research_case_id"],
                "created_at": case["record"].get("created_at"),
                "predicted_category": (
                    case["record"].get("predicted_category")
                    if isinstance(case["record"].get("predicted_category"), str)
                    and case["record"].get("predicted_category") in ALLOWED_CLASSES
                    else None
                ),
                "image_url": f"/admin/research-review/{case['record']['research_case_id']}/image",
            }
            for case in cases
        ],
        "count": len(cases),
    }


@router.get("/admin/research-review/{case_id}/image")
def get_pending_research_review_image(
    request: Request,
    case_id: str,
    user=Depends(require_data_reviewer),
):
    db = get_collections(request)
    case = _pending_review_case(request, db, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Pending research review not found.")
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "research_deidentification.image_viewed",
        "resource_id": case_id,
        "details": {},
        "created_at": datetime.now(timezone.utc),
    })
    path = private_file(request, case["image_key"])
    return FileResponse(
        path,
        media_type="image/png" if path.suffix.lower() == ".png" else "image/jpeg",
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


@router.post("/admin/research-review/{case_id}/approve")
async def approve_pending_research_review(
    request: Request,
    case_id: str,
    reviewer_attestation: bool = Form(...),
    reviewed_image: UploadFile = File(...),
    user=Depends(require_data_reviewer),
):
    if not reviewer_attestation:
        raise HTTPException(status_code=422, detail="Confirm that the image was reviewed and de-identified.")

    db = get_collections(request)
    initial_case = _pending_review_case(request, db, case_id)
    if not initial_case:
        raise HTTPException(status_code=404, detail="Pending research review not found.")

    image_contents, extension, width, height, _ = await validate_and_sanitize_image(reviewed_image)
    scope = {
        "_id": initial_case["mapping"]["analysis_id"],
        "patient_id": initial_case["mapping"]["patient_id"],
    }
    if not claim_analysis_operation(db, scope, "research_deidentification_review"):
        raise HTTPException(status_code=409, detail="This MRI record is being updated. Try again shortly.")

    reviewed_key = f"{uuid.uuid4().hex}.{extension}"
    old_staged_key = initial_case["image_key"]
    approved = False
    try:
        write_private_file(request, reviewed_key, image_contents)
        mongo_client = getattr(request.app.state, "mongo_client", None)
        if mongo_client is None:
            raise HTTPException(status_code=503, detail="Research review storage is not configured.")

        with mongo_client.start_session() as session:
            with session.start_transaction():
                case = _pending_review_case(request, db, case_id, session=session)
                if not case:
                    raise HTTPException(status_code=409, detail="Consent or review eligibility changed. Refresh the queue.")

                now = datetime.now(timezone.utc)
                scan_metadata = dict(case["record"].get("permitted_scan_metadata") or {})
                if "scan_dimensions" in case["record"].get("permitted_data_categories", []):
                    scan_metadata.update({"width": width, "height": height})

                dataset_update = db.research_dataset.update_one(
                    {
                        "research_case_id": case_id,
                        "status": "pending_review",
                        "research_eligible": False,
                    },
                    {"$set": {
                        "deidentified": True,
                        "deidentified_mri_path": reviewed_key,
                        "staged_image_storage_key": None,
                        "deidentification_status": "verified",
                        "deidentification_reviewed_at": now,
                        "deidentification_reviewed_by": user["_id"],
                        "research_eligible": True,
                        "status": "approved",
                        "permitted_scan_metadata": scan_metadata,
                        "last_updated_at": now,
                    }},
                    session=session,
                )
                if dataset_update.matched_count != 1:
                    raise HTTPException(status_code=409, detail="This research case was already reviewed.")

                consent_update = db.research_consents.update_one(
                    {
                        "_id": case["mapping"]["analysis_id"],
                        "patient_id": case["mapping"]["patient_id"],
                        "consent": True,
                        "status": "active",
                        "consent_withdrawn": {"$ne": True},
                        "research_case_id": case_id,
                    },
                    {"$set": {
                        "deidentified": True,
                        "deidentification_status": "verified",
                        "deidentification_reviewed_at": now,
                        "research_eligible": True,
                        "research_image_storage_key": reviewed_key,
                        "research_sync_status": "approved",
                        "updated_at": now,
                    }},
                    session=session,
                )
                if consent_update.matched_count != 1:
                    raise HTTPException(status_code=409, detail="Current consent is no longer active.")

                mapping_update = db.research_case_mappings.update_one(
                    {
                        "research_case_id": case_id,
                        "analysis_id": case["mapping"]["analysis_id"],
                        "patient_id": case["mapping"]["patient_id"],
                    },
                    {"$set": {"staged_image_storage_key": reviewed_key, "updated_at": now}},
                    session=session,
                )
                if mapping_update.matched_count != 1:
                    raise HTTPException(status_code=409, detail="Research case mapping changed during review.")

                db.audit_logs.insert_one({
                    "actor_id": user["_id"],
                    "event": "research_deidentification.approved",
                    "resource_id": case_id,
                    "details": {"image_width": width, "image_height": height},
                    "created_at": now,
                }, session=session)
        approved = True
    finally:
        if not approved:
            try:
                private_file_path(request, reviewed_key).unlink(missing_ok=True)
            except OSError:
                logger.exception("Unable to remove a failed research review image for case %s", case_id)
        release_analysis_operation(db, scope, "research_deidentification_review")

    try:
        private_file_path(request, old_staged_key).unlink(missing_ok=True)
    except OSError:
        logger.exception("Unable to remove a superseded staged image for case %s", case_id)

    return {"case_id": case_id, "status": "approved"}


def _staged_eligible_cases(request: Request, db) -> list[dict]:
    records = db.research_dataset.find({
        "status": "approved",
        "deidentified": True,
        "deidentification_status": "verified",
        "deidentification_reviewed_at": {"$exists": True},
        "research_eligible": True,
    })
    cases = []
    for record in records:
        case_id = record.get("research_case_id")
        image_key = record.get("deidentified_mri_path")
        if not isinstance(case_id, str) or not CASE_ID_PATTERN.fullmatch(case_id):
            continue
        mapping = db.research_case_mappings.find_one({"research_case_id": case_id})
        if not mapping or not isinstance(mapping.get("patient_id"), ObjectId) or not isinstance(mapping.get("analysis_id"), str):
            continue

        patient_id = mapping["patient_id"]
        analysis_id = mapping["analysis_id"]
        consent = db.research_consents.find_one({"_id": analysis_id, "patient_id": patient_id})
        if (
            not consent
            or consent.get("consent") is not True
            or consent.get("status") != "active"
            or consent.get("consent_withdrawn") is True
            or consent.get("research_case_id") != case_id
        ):
            continue
        permitted_categories = consent.get("permitted_data_categories")
        if not isinstance(permitted_categories, list) or not {"mri_image", "ai_analysis_report"}.issubset(permitted_categories):
            continue

        patient = db.users.find_one({"_id": patient_id, "email_verified": True})
        if (
            not patient
            or not account_is_active(patient)
            or "patient" not in authorized_roles(patient)
        ):
            continue
        analysis = db.analysis_results.find_one({
            "_id": analysis_id,
            "patient_id": patient_id,
            "status": "completed",
        })
        upload = db.mri_uploads.find_one({
            "_id": analysis_id,
            "patient_id": patient_id,
            "status": "completed",
        })
        if not analysis or not upload or upload.get("storage_key") == image_key:
            continue
        if not _valid_research_image(request, image_key):
            continue
        cases.append({
            "research_record": record,
            "consent": consent,
            "image_key": image_key,
            "summary": _staged_case_summary(record),
        })
    return cases


def _legacy_eligible_cases(request: Request, db) -> list[dict]:
    eligible_consents = db.research_consents.find({
        "consent": True,
        "status": "active",
        "deidentified": True,
        "deidentification_status": "verified",
        "deidentification_reviewed_at": {"$exists": True},
        "research_eligible": True,
    })
    cases = []
    for consent in eligible_consents:
        if consent.get("research_case_id") or consent.get("consent_withdrawn") is True:
            continue
        analysis_id = consent.get("analysis_id")
        patient_id = consent.get("patient_id")
        image_key = consent.get("research_image_storage_key")
        reviewed_at = consent.get("deidentification_reviewed_at")
        if (
            not isinstance(analysis_id, str)
            or not isinstance(patient_id, ObjectId)
            or not isinstance(reviewed_at, datetime)
        ):
            continue
        if not _valid_research_image(request, image_key):
            continue
        patient = db.users.find_one({"_id": patient_id, "email_verified": True})
        if not patient or not account_is_active(patient) or "patient" not in authorized_roles(patient):
            continue
        analysis = db.analysis_results.find_one({
            "_id": analysis_id,
            "patient_id": patient_id,
            "status": "completed",
        })
        upload = db.mri_uploads.find_one({
            "_id": analysis_id,
            "patient_id": patient_id,
            "status": "completed",
        })
        if not analysis or not upload or analysis.get("analysis_id") != analysis_id:
            continue
        if upload.get("storage_key") == image_key:
            continue
        cases.append({
            "consent": consent,
            "analysis": analysis,
            "upload": upload,
            "image_key": image_key,
            "summary": _case_summary(consent, analysis, upload),
        })
    return cases


def _eligible_cases(request: Request, db) -> list[dict]:
    staged = _staged_eligible_cases(request, db)
    staged_ids = {case["summary"]["case_id"] for case in staged}
    legacy = [
        case for case in _legacy_eligible_cases(request, db)
        if case["summary"]["case_id"] not in staged_ids
    ]
    return staged + legacy


def _find_eligible_case(request: Request, db, case_id: str) -> dict:
    if not CASE_ID_PATTERN.fullmatch(case_id):
        raise HTTPException(status_code=404, detail="Research case not found or no longer available.")
    for case in _eligible_cases(request, db):
        if case["summary"]["case_id"] == case_id:
            return case
    raise HTTPException(status_code=404, detail="Research case not found or no longer available.")


def _audit_case_access(db, user, case_id: str, action: str) -> None:
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": f"research.case.{action}",
        "resource_id": case_id,
        "details": {},
        "created_at": datetime.now(timezone.utc),
    })


def _case_report(case: dict) -> dict:
    if "research_record" in case:
        report = case["research_record"].get("deidentified_report") or {}
        predicted_class = case["summary"].get("predicted_class")
        return {
            "case_id": case["summary"]["case_id"],
            "generated_at": _date_only(report.get("generated_at")),
            "predicted_class": predicted_class,
            "category": ALLOWED_CATEGORIES.get(predicted_class),
            "confidence": case["summary"].get("confidence"),
            "scan_information": case["summary"]["scan_information"],
            "disclaimer": "Research model output only; not a diagnosis or a measure of clinical certainty.",
        }
    analysis = case["analysis"]
    predicted_class = _predicted_class(analysis)
    return {
        "case_id": case["summary"]["case_id"],
        "generated_at": case["summary"].get("added_at"),
        "predicted_class": predicted_class if predicted_class in ALLOWED_CLASSES else None,
        "category": ALLOWED_CATEGORIES.get(predicted_class),
        "confidence": _confidence(analysis),
        "scan_information": case["summary"]["scan_information"],
        "disclaimer": "Research model output only; not a diagnosis or a measure of clinical certainty.",
    }


def _filtered_cases(
    request: Request,
    db,
    query: str = "",
    category: Optional[str] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    has_report: Optional[bool] = None,
) -> list[dict]:
    cases = _eligible_cases(request, db)
    query = query.strip().lower()
    filtered = []
    for case in cases:
        summary = case["summary"]
        scan_date = summary.get("scan_date")
        if query and query not in summary["case_id"].lower():
            continue
        if category and summary.get("predicted_class") != category:
            continue
        if has_report is not None and summary["report_available"] != has_report:
            continue
        if start_date or end_date:
            try:
                parsed_scan_date = date.fromisoformat(scan_date) if scan_date else None
            except ValueError:
                parsed_scan_date = None
            if parsed_scan_date is None:
                continue
            if start_date and parsed_scan_date < start_date:
                continue
            if end_date and parsed_scan_date > end_date:
                continue
        filtered.append(case)
    filtered.sort(key=_added_sort_key, reverse=True)
    return filtered


@router.get("/researcher/dashboard")
def researcher_dashboard(request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    cases = _eligible_cases(request, db)
    category_counts = Counter(case["summary"].get("predicted_class") or "unclassified" for case in cases)
    sorted_cases = sorted(cases, key=_added_sort_key, reverse=True)
    saved_records = list(db.researcher_saved_cases.find(
        {"researcher_id": user["_id"]},
        {"case_id": 1, "created_at": 1, "_id": 0},
    ).sort("created_at", -1))
    saved = {item["case_id"] for item in saved_records}
    activity = list(db.audit_logs.find(
        {"actor_id": user["_id"], "event": {"$in": [
            "research.case.viewed",
            "research.case.image_viewed",
            "research.case.report_viewed",
            "research.case.report_listed",
            "research.case.compared",
            "research.case.saved",
            "research.case.saved_case_viewed",
        ]}},
        {"event": 1, "resource_id": 1, "created_at": 1, "_id": 0},
    ).sort("created_at", -1).limit(10))
    viewed_ids = []
    for entry in activity:
        case_id = entry.get("resource_id")
        if (
            entry.get("event") in {"research.case.viewed", "research.case.image_viewed", "research.case.report_viewed"}
            and CASE_ID_PATTERN.fullmatch(case_id or "")
            and case_id not in viewed_ids
        ):
            viewed_ids.append(case_id)
    cases_by_id = {case["summary"]["case_id"]: case["summary"] for case in cases}
    recent_viewed = [cases_by_id[case_id] for case_id in viewed_ids if case_id in cases_by_id][:5]
    recent_saved = [
        cases_by_id[item["case_id"]]
        for item in saved_records
        if item.get("case_id") in cases_by_id
    ][:5]
    return {
        "total_approved_records": len(cases),
        "available_cases": len(cases),
        "saved_cases": sum(1 for case_id in saved if case_id in cases_by_id),
        "category_distribution": [
            {"category": category, "count": count}
            for category, count in sorted(category_counts.items())
        ],
        "recent_cases": [case["summary"] for case in sorted_cases[:5]],
        "recently_viewed_cases": recent_viewed,
        "recent_saved_cases": recent_saved,
        "recent_activity": [
            {
                "action": entry["event"].rsplit(".", 1)[-1],
                "case_id": entry["resource_id"],
                "created_at": entry["created_at"],
            }
            for entry in activity
            if entry.get("resource_id") in cases_by_id
        ][:8],
        "eligibility_notice": "Consented records are staged separately and remain unavailable until a trusted de-identification review verifies the research image. Researchers see only approved de-identified records.",
    }


@router.get("/researcher/dataset")
@router.get("/researcher/approved-dataset", include_in_schema=False)
def researcher_dataset(
    request: Request,
    response: Response,
    q: str = Query(default="", max_length=64),
    category: Optional[str] = Query(default=None, pattern="^(glioma|meningioma|pituitary|notumor)$"),
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    has_report: Optional[bool] = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    user=Depends(require_researcher),
):
    _disable_cache(response)
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=422, detail="Start date must not be after end date.")
    db = get_collections(request)
    cases = _filtered_cases(request, db, q, category, start_date, end_date, has_report)
    start = (page - 1) * page_size
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "research.dataset.viewed",
        "resource_id": None,
        "details": {"returned_count": min(max(len(cases) - start, 0), page_size)},
        "created_at": datetime.now(timezone.utc),
    })
    return {
        "items": [case["summary"] for case in cases[start:start + page_size]],
        "count": len(cases),
        "page": page,
        "page_size": page_size,
        "total_pages": (len(cases) + page_size - 1) // page_size,
        "eligibility_notice": "Only currently consented records with a verified de-identification review and a separate research image are returned. New records remain private while awaiting review.",
    }


@router.get("/researcher/cases/similar")
def similar_research_cases(
    request: Request,
    response: Response,
    category: str = Query(pattern="^(glioma|meningioma|pituitary|notumor)$"),
    min_width: Optional[int] = Query(default=None, ge=1, le=40000),
    max_width: Optional[int] = Query(default=None, ge=1, le=40000),
    user=Depends(require_researcher),
):
    _disable_cache(response)
    if min_width and max_width and min_width > max_width:
        raise HTTPException(status_code=422, detail="Minimum width must not exceed maximum width.")
    cases = _eligible_cases(request, get_collections(request))
    results = []
    for case in cases:
        summary = case["summary"]
        width = summary["scan_information"].get("width")
        if summary.get("predicted_class") != category:
            continue
        if min_width and (not isinstance(width, int) or width < min_width):
            continue
        if max_width and (not isinstance(width, int) or width > max_width):
            continue
        results.append(summary)
    db = get_collections(request)
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "research.similar_cases.viewed",
        "resource_id": None,
        "details": {"returned_count": len(results)},
        "created_at": datetime.now(timezone.utc),
    })
    return {
        "items": results,
        "count": len(results),
        "match_type": "predicted_category_and_available_metadata",
        "notice": "Matching predicted categories and image dimensions is not image similarity or medical similarity analysis.",
    }


@router.post("/researcher/cases/compare")
def compare_research_cases(data: CompareCasesRequest, request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    if len(set(data.case_ids)) != len(data.case_ids):
        raise HTTPException(status_code=422, detail="Choose distinct research cases.")
    db = get_collections(request)
    cases = [_find_eligible_case(request, db, case_id) for case_id in data.case_ids]
    summaries = [case["summary"] for case in cases]
    for case in cases:
        _audit_case_access(db, user, case["summary"]["case_id"], "compared")
    return {
        "items": [
            {
                **summary,
                "category": ALLOWED_CATEGORIES.get(summary.get("predicted_class")),
                "report_summary": _case_report(case),
            }
            for case, summary in zip(cases, summaries)
        ],
    }


@router.get("/researcher/cases/{case_id}")
def researcher_case_detail(case_id: str, request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    case = _find_eligible_case(request, db, case_id)
    _audit_case_access(db, user, case_id, "viewed")
    return {
        **case["summary"],
        "category": ALLOWED_CATEGORIES.get(case["summary"].get("predicted_class")),
        "analysis_history": [_case_report(case)],
    }


@router.get("/researcher/cases/{case_id}/image")
def researcher_case_image(case_id: str, request: Request, user=Depends(require_researcher)):
    db = get_collections(request)
    case = _find_eligible_case(request, db, case_id)
    image_key = case["image_key"]
    _audit_case_access(db, user, case_id, "image_viewed")
    path = private_file(request, image_key)
    extension = Path(image_key).suffix.lower()
    media_type = {"jpg": "image/jpeg", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(extension, "application/octet-stream")
    return FileResponse(
        path,
        media_type=media_type,
        filename=f"research-case-{case_id}{extension}",
        content_disposition_type="inline",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/researcher/cases/{case_id}/report")
def researcher_case_report(case_id: str, request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    case = _find_eligible_case(request, db, case_id)
    _audit_case_access(db, user, case_id, "report_viewed")
    return _case_report(case)


@router.get("/researcher/analytics")
def researcher_analytics(request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    cases = _eligible_cases(request, get_collections(request))
    categories = Counter()
    confidence_buckets = Counter()
    dimensions = Counter()
    additions = defaultdict(int)
    for case in cases:
        summary = case["summary"]
        category = summary.get("predicted_class") or "unclassified"
        categories[category] += 1
        confidence = summary.get("confidence")
        if isinstance(confidence, (int, float)):
            confidence_buckets[f"{int(confidence // 10) * 10}-{min(int(confidence // 10) * 10 + 9, 100)}%"] += 1
        width = summary["scan_information"].get("width")
        height = summary["scan_information"].get("height")
        if isinstance(width, int) and isinstance(height, int):
            dimensions[f"{width} × {height}"] += 1
        added_at = summary.get("added_at")
        if isinstance(added_at, str):
            try:
                additions[date.fromisoformat(added_at).isoformat()] += 1
            except ValueError:
                continue
    return {
        "dataset_size": len(cases),
        "category_distribution": [{"category": key, "count": value} for key, value in sorted(categories.items())],
        "image_dimensions": [{"dimensions": key, "count": value} for key, value in sorted(dimensions.items())],
        "confidence_distribution": [{"range": key, "count": value} for key, value in sorted(confidence_buckets.items())],
        "dataset_additions": [{"date": key, "count": value} for key, value in sorted(additions.items())],
        "insufficient_data": not cases,
    }


@router.get("/researcher/saved-cases")
def researcher_saved_cases(request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    eligible = {
        case["summary"]["case_id"]: case["summary"]
        for case in _eligible_cases(request, db)
    }
    saved = list(db.researcher_saved_cases.find(
        {"researcher_id": user["_id"]},
        {"_id": 0, "case_id": 1, "created_at": 1},
    ).sort("created_at", -1))
    for item in saved:
        if item.get("case_id") in eligible:
            _audit_case_access(db, user, item["case_id"], "saved_case_viewed")
    return {
        "items": [
            {**eligible[item["case_id"]], "saved_at": item.get("created_at")}
            for item in saved
            if item.get("case_id") in eligible
        ],
    }


@router.post("/researcher/saved-cases", status_code=201)
def save_research_case(data: SavedCaseRequest, request: Request, user=Depends(require_researcher)):
    db = get_collections(request)
    case = _find_eligible_case(request, db, data.case_id)
    db.researcher_saved_cases.update_one(
        {"researcher_id": user["_id"], "case_id": data.case_id},
        {"$setOnInsert": {"researcher_id": user["_id"], "case_id": data.case_id, "created_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    _audit_case_access(db, user, case["summary"]["case_id"], "saved")
    return {"case_id": data.case_id, "saved": True}


@router.delete("/researcher/saved-cases/{case_id}", status_code=204)
def remove_saved_research_case(case_id: str, request: Request, user=Depends(require_researcher)):
    if not CASE_ID_PATTERN.fullmatch(case_id):
        raise HTTPException(status_code=404, detail="Saved research case not found.")
    db = get_collections(request)
    db.researcher_saved_cases.delete_one({"researcher_id": user["_id"], "case_id": case_id})


@router.get("/researcher/reports")
def researcher_reports(request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    cases = _eligible_cases(request, db)
    for case in cases:
        _audit_case_access(db, user, case["summary"]["case_id"], "report_listed")
    return {
        "items": [
            {
                "case_id": case["summary"]["case_id"],
                "generated_at": case["summary"].get("added_at"),
                "category": ALLOWED_CATEGORIES.get(case["summary"].get("predicted_class")),
                "confidence": case["summary"].get("confidence"),
                "report_url": f"/researcher/cases/{case['summary']['case_id']}/report",
            }
            for case in cases
        ],
        "count": len(cases),
    }


@router.get("/researcher/reports/export")
def export_research_summary(request: Request, user=Depends(require_researcher)):
    db = get_collections(request)
    cases = _eligible_cases(request, db)
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "research.aggregate_exported",
        "resource_id": None,
        "details": {"record_count": len(cases)},
        "created_at": datetime.now(timezone.utc),
    })
    counts = Counter(case["summary"].get("predicted_class") or "unclassified" for case in cases)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Tumor category", "Approved case count"])
    for category, count in sorted(counts.items()):
        writer.writerow([ALLOWED_CATEGORIES.get(category, category), count])
    writer.writerow(["Total approved cases", len(cases)])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="medvision-research-summary.csv"', "Cache-Control": "no-store"},
    )


@router.get("/researcher/profile")
def researcher_profile(request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    profile = db.researcher_profiles.find_one({"user_id": user["_id"]}) or {}
    return {
        "name": profile.get("name", user.get("name", "")),
        "email": user.get("email", ""),
        "institution": profile.get("institution", ""),
        "interests": profile.get("interests", []),
        "avatar_url": "/researcher/profile/avatar" if profile.get("avatar_storage_key") else None,
    }


@router.put("/researcher/profile")
def update_researcher_profile(data: ResearcherProfileUpdate, request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    db = get_collections(request)
    updates = data.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"] is None:
        updates.pop("name")
    if "name" in updates:
        updates["name"] = updates["name"].strip()
        if not updates["name"]:
            raise HTTPException(status_code=422, detail="Researcher name cannot be blank.")
        db.users.update_one({"_id": user["_id"]}, {"$set": {"name": updates["name"]}})
    if "institution" in updates:
        updates["institution"] = (updates["institution"] or "").strip()
    if "interests" in updates:
        updates["interests"] = list(dict.fromkeys(
            interest.strip()[:80]
            for interest in (updates["interests"] or [])
            if interest.strip()
        ))
    db.researcher_profiles.update_one(
        {"user_id": user["_id"]},
        {"$set": updates, "$setOnInsert": {"user_id": user["_id"], "created_at": user.get("created_at", datetime.now(timezone.utc))}},
        upsert=True,
    )
    return researcher_profile(request, response, user)


@router.post("/researcher/profile/avatar", status_code=201)
async def upload_researcher_avatar(request: Request, response: Response, file: UploadFile = File(...), user=Depends(require_researcher)):
    _disable_cache(response)
    contents, extension = await validate_and_sanitize_avatar(file)
    key = f"{uuid.uuid4().hex}.{extension}"
    write_private_file(request, key, contents)
    db = get_collections(request)
    profile = db.researcher_profiles.find_one({"user_id": user["_id"]}) or {}
    db.researcher_profiles.update_one(
        {"user_id": user["_id"]},
        {"$set": {"avatar_storage_key": key}, "$setOnInsert": {"user_id": user["_id"], "created_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    old_key = profile.get("avatar_storage_key")
    if old_key and old_key != key:
        try:
            private_file(request, old_key).unlink(missing_ok=True)
        except HTTPException:
            pass
    return {"avatar_url": "/researcher/profile/avatar"}


@router.get("/researcher/profile/avatar")
def researcher_avatar(request: Request, user=Depends(require_researcher)):
    profile = get_collections(request).researcher_profiles.find_one({"user_id": user["_id"]}) or {}
    key = profile.get("avatar_storage_key")
    if not key:
        raise HTTPException(status_code=404, detail="Profile image not found.")
    return FileResponse(private_file(request, key), headers={"Cache-Control": "private, no-store"})


@router.get("/researcher/settings")
def researcher_settings(request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    profile = get_collections(request).researcher_profiles.find_one({"user_id": user["_id"]}) or {}
    settings = profile.get("settings") or {}
    return {
        "research_updates": bool(settings.get("research_updates", False)),
        "compact_tables": bool(settings.get("compact_tables", False)),
    }


@router.put("/researcher/settings")
def update_researcher_settings(data: ResearcherSettingsUpdate, request: Request, response: Response, user=Depends(require_researcher)):
    _disable_cache(response)
    updates = data.model_dump(exclude_unset=True)
    db = get_collections(request)
    profile = db.researcher_profiles.find_one({"user_id": user["_id"]}) or {}
    settings = {**(profile.get("settings") or {}), **updates}
    db.researcher_profiles.update_one(
        {"user_id": user["_id"]},
        {"$set": {"settings": settings}, "$setOnInsert": {"user_id": user["_id"], "created_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    return researcher_settings(request, response, user)


@router.post("/researcher/account/password", status_code=204)
def change_researcher_password(data: PasswordUpdate, request: Request, user=Depends(require_researcher)):
    password_hash = request.app.state.password_hash
    if not password_hash.verify(data.current_password, user["password"]):
        raise HTTPException(status_code=400, detail="The current password is incorrect.")
    if data.current_password == data.new_password:
        raise HTTPException(status_code=422, detail="Choose a new password different from your current password.")
    get_collections(request).users.update_one(
        {"_id": user["_id"]},
        {"$set": {"password": password_hash.hash(data.new_password)}, "$inc": {"auth_version": 1}},
    )


@router.post("/researcher/logout", status_code=204)
def researcher_logout(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    user=Depends(require_researcher),
):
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
    get_collections(request).audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "researcher.account.logged_out",
        "resource_id": None,
        "details": {},
        "created_at": datetime.now(timezone.utc),
    })
