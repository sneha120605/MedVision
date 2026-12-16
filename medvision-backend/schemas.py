
from pydantic import BaseModel, EmailStr, Field
from typing import Literal


Portal = Literal["patient", "researcher"]


# -----------------------------------------
# PATIENT REGISTRATION
# -----------------------------------------

class PatientRegister(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    password: str = Field(min_length=8)


# -----------------------------------------
# RESEARCHER REGISTRATION
# -----------------------------------------

class ResearcherRegister(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    institution: str | None = None
    password: str = Field(min_length=8)


# -----------------------------------------
# REGISTRATION OTP VERIFICATION
# -----------------------------------------

class VerifyRegistrationOTP(BaseModel):
    email: EmailStr
    otp: str = Field(
        min_length=6,
        max_length=6,
        pattern=r"^\d{6}$"
    )


# -----------------------------------------
# LOGIN REQUEST
# -----------------------------------------

class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    active_portal: Portal | None = None


# -----------------------------------------
# LOGIN OTP VERIFICATION
# -----------------------------------------

class VerifyLoginOTP(BaseModel):
    email: EmailStr
    otp: str = Field(
        min_length=6,
        max_length=6,
        pattern=r"^\d{6}$"
    )
    active_portal: Portal | None = None


class RoleAccessRequestStart(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=256)
    requested_role: Portal
    research_institution: str | None = Field(default=None, max_length=160)
    research_interests: list[str] = Field(default_factory=list, max_length=20)


class VerifyRoleAccessRequestOTP(BaseModel):
    email: EmailStr
    otp: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    requested_role: Portal


class RoleAccessRequestDecision(BaseModel):
    decision: Literal["approved", "rejected"]
