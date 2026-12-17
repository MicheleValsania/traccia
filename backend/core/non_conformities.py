"""Non-conformities: open from the phone (automatically for temperatures out of limits, or by hand),
closed with cause and corrective action, then verified by a manager. Records are never deleted."""

from __future__ import annotations

from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .haccp_serializers import _person_name
from .haccp_views import _api_key_is_valid, _ensure_access, _membership_role, _organization_id_for_request, _resolve_site
from .models import (
    HaccpSchedule,
    MembershipRole,
    NonConformity,
    NonConformitySource,
    NonConformityStatus,
    TemperatureReading,
)
from .services import log_audit_event

# Closing and verifying a non-conformity is for people who manage the kitchen.
CLOSE_ROLES = {MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.CHEF}
MAX_TEXT = 2000


def _text(value) -> str:
    return str(value or "").strip()[:MAX_TEXT]


def _user_or_none(request):
    user = getattr(request, "user", None)
    return user if getattr(user, "is_authenticated", False) else None


def serialize_non_conformity(row: NonConformity) -> dict:
    return {
        "id": str(row.id),
        "site": str(row.site.external_id or row.site_id),
        "site_code": row.site.code,
        "source": row.source,
        "status": row.status,
        "title": row.title,
        "description": row.description,
        "immediate_action": row.immediate_action,
        "root_cause": row.root_cause,
        "corrective_action": row.corrective_action,
        "verification_note": row.verification_note,
        "cold_point": str(row.cold_point_id) if row.cold_point_id else None,
        "cold_point_label": row.cold_point.name if row.cold_point_id else "",
        "schedule": str(row.schedule_id) if row.schedule_id else None,
        "temperature_reading": str(row.temperature_reading_id) if row.temperature_reading_id else None,
        "opened_at": row.opened_at.isoformat(),
        "opened_by_name": _person_name(row.opened_by) or (row.metadata or {}).get("opened_by_name"),
        "closed_at": row.closed_at.isoformat() if row.closed_at else None,
        "closed_by_name": _person_name(row.closed_by) or (row.metadata or {}).get("closed_by_name"),
        "verified_at": row.verified_at.isoformat() if row.verified_at else None,
        "verified_by_name": _person_name(row.verified_by) or (row.metadata or {}).get("verified_by_name"),
        "metadata": row.metadata or {},
    }


def open_for_temperature(reading: TemperatureReading, *, warnings: list[str], immediate_action: str, user=None):
    """A reading outside its limits opens a non-conformity; the action typed on the phone is the first answer."""
    if not warnings:
        return None
    point = reading.cold_point
    return NonConformity.objects.create(
        site=reading.site,
        source=NonConformitySource.TEMPERATURE,
        temperature_reading=reading,
        cold_point=point,
        title=(point.name if point else reading.device_label) or reading.device_type,
        immediate_action=_text(immediate_action),
        opened_at=reading.observed_at,
        opened_by=user,
        metadata={
            "kind": "temperature_out_of_range",
            "temperature_celsius": str(reading.temperature_celsius),
            "min_celsius": str(point.min_temp_celsius) if point and point.min_temp_celsius is not None else None,
            "max_celsius": str(point.max_temp_celsius) if point and point.max_temp_celsius is not None else None,
            "warnings": warnings,
        },
    )


def _queryset():
    return NonConformity.objects.select_related("site", "cold_point", "opened_by", "closed_by", "verified_by")


class NonConformityListCreateView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        site = _resolve_site(request.query_params.get("site"), _organization_id_for_request(request))
        if not site:
            return Response({"detail": "site query parameter is required."}, status=status.HTTP_400_BAD_REQUEST)
        auth_error = _ensure_access(request, site)
        if auth_error:
            return auth_error
        qs = _queryset().filter(site=site)
        wanted = _text(request.query_params.get("status") or "todo")
        if wanted == "todo":
            qs = qs.filter(status__in=[NonConformityStatus.OPEN, NonConformityStatus.CLOSED])
        elif wanted in NonConformityStatus.values:
            qs = qs.filter(status=wanted)
        try:
            limit = max(1, min(int(request.query_params.get("limit") or 200), 500))
        except ValueError:
            limit = 200
        return Response({"results": [serialize_non_conformity(row) for row in qs[:limit]]})

    @transaction.atomic
    def post(self, request):
        """Report a problem by hand (e.g. a cleaning that could not be done)."""
        payload = request.data or {}
        site = _resolve_site(payload.get("site"), _organization_id_for_request(request))
        if not site:
            return Response({"detail": "Unknown site."}, status=status.HTTP_400_BAD_REQUEST)
        auth_error = _ensure_access(request, site, write=True)
        if auth_error:
            return auth_error
        title = _text(payload.get("title"))[:255]
        if not title:
            return Response({"detail": "title is required."}, status=status.HTTP_400_BAD_REQUEST)
        source = _text(payload.get("source")) or NonConformitySource.MANUAL
        if source not in {NonConformitySource.MANUAL, NonConformitySource.CLEANING}:
            return Response({"detail": "Unsupported source."}, status=status.HTTP_400_BAD_REQUEST)
        schedule = None
        if payload.get("schedule"):
            schedule = HaccpSchedule.objects.filter(pk=payload.get("schedule"), site=site).first()
            if not schedule:
                return Response({"detail": "Unknown schedule for this site."}, status=status.HTTP_400_BAD_REQUEST)
        row = NonConformity.objects.create(
            site=site,
            source=source,
            schedule=schedule,
            title=title,
            description=_text(payload.get("description")),
            immediate_action=_text(payload.get("immediate_action")),
            opened_by=_user_or_none(request),
        )
        log_audit_event(
            action="NON_CONFORMITY_OPENED", request=request, site=site,
            object_type="NonConformity", object_id=str(row.id), payload={"source": source, "title": title},
        )
        return Response(serialize_non_conformity(row), status=status.HTTP_201_CREATED)


class NonConformityDetailView(APIView):
    permission_classes = [AllowAny]

    @transaction.atomic
    def patch(self, request, nc_id):
        row = _queryset().select_for_update(of=("self",)).filter(pk=nc_id).first()
        if not row:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        auth_error = _ensure_access(request, row.site, write=True)
        if auth_error:
            return auth_error
        if not _api_key_is_valid(request) and _membership_role(request.user, row.site) not in CLOSE_ROLES:
            return Response({"detail": "Only a manager closes or verifies.", "code": "role_forbidden"}, status=status.HTTP_403_FORBIDDEN)
        payload = request.data or {}
        action = _text(payload.get("action"))
        user = _user_or_none(request)
        # From CookOps (integration key) the person is named by CookOps, which checked their role.
        actor_name = _text(payload.get("actor_name"))[:150] if _api_key_is_valid(request) else ""
        now = timezone.now()
        if action == "close":
            corrective = _text(payload.get("corrective_action"))
            if not corrective:
                return Response({"detail": "corrective_action is required.", "code": "corrective_required"}, status=status.HTTP_400_BAD_REQUEST)
            if row.status != NonConformityStatus.OPEN:
                return Response({"detail": "Only an open non-conformity can be closed.", "code": "not_open"}, status=status.HTTP_409_CONFLICT)
            row.root_cause = _text(payload.get("root_cause"))
            row.corrective_action = corrective
            if "immediate_action" in payload and not row.immediate_action:
                row.immediate_action = _text(payload.get("immediate_action"))
            row.status, row.closed_at, row.closed_by = NonConformityStatus.CLOSED, now, user
            row.metadata = {**(row.metadata or {}), "closed_by_name": actor_name or None}
        elif action == "verify":
            if row.status != NonConformityStatus.CLOSED:
                return Response({"detail": "Close it before verifying.", "code": "not_closed"}, status=status.HTTP_409_CONFLICT)
            row.verification_note = _text(payload.get("verification_note"))
            row.status, row.verified_at, row.verified_by = NonConformityStatus.VERIFIED, now, user
            row.metadata = {**(row.metadata or {}), "verified_by_name": actor_name or None}
        elif action == "reopen":
            # The correction did not hold: back to open, the previous answers stay in the audit log.
            if row.status == NonConformityStatus.OPEN:
                return Response({"detail": "Already open.", "code": "already_open"}, status=status.HTTP_409_CONFLICT)
            row.status, row.closed_at, row.closed_by, row.verified_at, row.verified_by = NonConformityStatus.OPEN, None, None, None, None
        else:
            return Response({"detail": "action must be close, verify or reopen."}, status=status.HTTP_400_BAD_REQUEST)
        row.save()
        log_audit_event(
            action=f"NON_CONFORMITY_{action.upper()}", request=request, site=row.site,
            object_type="NonConformity", object_id=str(row.id),
            payload={"root_cause": row.root_cause, "corrective_action": row.corrective_action, "verification_note": row.verification_note},
        )
        return Response(serialize_non_conformity(row))
