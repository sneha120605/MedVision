from collections.abc import Mapping


PORTAL_ROLES = frozenset({"patient", "researcher"})
INACTIVE_ACCOUNT_STATUSES = frozenset({"disabled", "inactive", "suspended", "deleted"})


def authorized_roles(user: Mapping[str, object]) -> list[str]:
    roles = user.get("roles")
    if isinstance(roles, list):
        return list(dict.fromkeys(
            role for role in roles
            if isinstance(role, str) and role in PORTAL_ROLES
        ))

    legacy_role = user.get("role")
    return [legacy_role] if isinstance(legacy_role, str) and legacy_role in PORTAL_ROLES else []


def resolve_active_portal(user: Mapping[str, object], requested_portal: str | None = None) -> str | None:
    roles = authorized_roles(user)
    selected_portal = requested_portal
    if selected_portal is None:
        primary_role = user.get("role")
        selected_portal = primary_role if primary_role in roles else (roles[0] if len(roles) == 1 else None)
    return selected_portal if isinstance(selected_portal, str) and selected_portal in roles else None


def account_is_active(user: Mapping[str, object]) -> bool:
    if user.get("is_active") is False:
        return False
    status = user.get("account_status", user.get("status"))
    return not (
        isinstance(status, str)
        and status.strip().lower() in INACTIVE_ACCOUNT_STATUSES
    )


def roles_after_approval(user: Mapping[str, object], requested_role: str) -> list[str]:
    if requested_role not in PORTAL_ROLES:
        raise ValueError("The requested role is not a supported portal.")
    return list(dict.fromkeys([*authorized_roles(user), requested_role]))


def is_configured_admin(user: Mapping[str, object], admin_email: object) -> bool:
    email = user.get("email")
    return (
        isinstance(email, str)
        and isinstance(admin_email, str)
        and email.lower() == admin_email.lower()
    )
