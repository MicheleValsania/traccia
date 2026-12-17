"""Regular checks that are not temperatures of cold points. First kind: frying oil.

Oil (decisions of 17/12/2026): one check a day per fryer; the tester light (green / orange / red) plus what
was done (nothing / filtered / oil changed). Red is a non-conformity only if the oil was not changed.
Reference: oils with more than 25 % polar compounds are unfit (décret n° 2008-184, art. 8); quality to be
checked every day or before each use. The tester's colours map to that threshold.
"""

from __future__ import annotations

from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .haccp_serializers import serialize_schedule
from .haccp_views import (
    _api_key_is_valid,
    _ensure_access,
    _membership_role,
    _organization_id_for_request,
    _resolve_site,
    _safe_date,
    _schedule_queryset,
)
from .models import (
    ControlKind,
    ControlPoint,
    HaccpSchedule,
    HaccpScheduleStatus,
    HaccpTaskType,
    NonConformity,
    NonConformitySource,
)
from .non_conformities import CLOSE_ROLES
from .services import log_audit_event

OIL_LEVELS = ("green", "orange", "red")
OIL_ACTIONS = ("none", "filtered", "changed")


class InvalidResult(ValueError):
    pass


def judge(kind: str, result: dict) -> tuple[dict, str]:
    """Clean the values sent by the phone and decide the outcome: ok, warning or nonconform."""
    if kind == ControlKind.OIL:
        level = str((result or {}).get("level") or "")
        action = str((result or {}).get("action") or "none")
        if level not in OIL_LEVELS or action not in OIL_ACTIONS:
            raise InvalidResult("level must be green, orange or red; action none, filtered or changed.")
        if action == "changed" or level == "green":
            outcome = "ok"
        elif level == "orange":
            outcome = "warning"
        else:
            outcome = "nonconform"
        return {"level": level, "action": action}, outcome
    raise InvalidResult("Unknown control kind.")


def _is_manager(request, site) -> bool:
    return _api_key_is_valid(request) or _membership_role(request.user, site) in CLOSE_ROLES


def serialize_point(point: ControlPoint) -> dict:
    return {"id": str(point.id), "kind": point.kind, "name": point.name, "sort_order": point.sort_order, "is_active": point.is_active}


class ControlPointListView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        site = _resolve_site(request.query_params.get("site"), _organization_id_for_request(request))
        if not site:
            return Response({"detail": "site query parameter is required."}, status=status.HTTP_400_BAD_REQUEST)
        auth_error = _ensure_access(request, site)
        if auth_error:
            return auth_error
        qs = ControlPoint.objects.filter(site=site)
        kind = str(request.query_params.get("kind") or "").strip()
        if kind:
            qs = qs.filter(kind=kind)
        if str(request.query_params.get("active") or "1") != "all":
            qs = qs.filter(is_active=True)
        return Response({"results": [serialize_point(row) for row in qs]})

    @transaction.atomic
    def post(self, request):
        payload = request.data or {}
        site = _resolve_site(payload.get("site"), _organization_id_for_request(request))
        if not site:
            return Response({"detail": "Unknown site."}, status=status.HTTP_400_BAD_REQUEST)
        auth_error = _ensure_access(request, site, write=True)
        if auth_error:
            return auth_error
        if not _is_manager(request, site):
            return Response({"detail": "Managers set up controls.", "code": "role_forbidden"}, status=status.HTTP_403_FORBIDDEN)
        kind = str(payload.get("kind") or "")
        name = " ".join(str(payload.get("name") or "").split())[:120]
        if kind not in ControlKind.values or not name:
            return Response({"detail": "kind and name are required."}, status=status.HTTP_400_BAD_REQUEST)
        point, created = ControlPoint.objects.get_or_create(site=site, kind=kind, name=name)
        if not created and not point.is_active:
            point.is_active = True
            point.save(update_fields=["is_active", "updated_at"])
        return Response(serialize_point(point), status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class ControlPointDetailView(APIView):
    permission_classes = [AllowAny]

    @transaction.atomic
    def patch(self, request, point_id):
        point = ControlPoint.objects.select_related("site").filter(pk=point_id).first()
        if not point:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        auth_error = _ensure_access(request, point.site, write=True)
        if auth_error:
            return auth_error
        if not _is_manager(request, point.site):
            return Response({"detail": "Managers set up controls.", "code": "role_forbidden"}, status=status.HTTP_403_FORBIDDEN)
        payload = request.data or {}
        if "name" in payload:
            name = " ".join(str(payload.get("name") or "").split())[:120]
            if not name:
                return Response({"detail": "name is required."}, status=status.HTTP_400_BAD_REQUEST)
            point.name = name
        if "is_active" in payload:
            # Removing a fryer only hides it: its past checks stay in the register.
            point.is_active = bool(payload.get("is_active"))
        if "sort_order" in payload:
            try:
                point.sort_order = max(0, int(payload.get("sort_order")))
            except (TypeError, ValueError):
                return Response({"detail": "sort_order must be a number."}, status=status.HTTP_400_BAD_REQUEST)
        point.save()
        return Response(serialize_point(point))


class ControlRecordListCreateView(APIView):
    """Checks done (one HaccpSchedule of type control each, already done when recorded)."""

    permission_classes = [AllowAny]

    def get(self, request):
        site = _resolve_site(request.query_params.get("site"), _organization_id_for_request(request))
        if not site:
            return Response({"detail": "site query parameter is required."}, status=status.HTTP_400_BAD_REQUEST)
        auth_error = _ensure_access(request, site)
        if auth_error:
            return auth_error
        qs = _schedule_queryset().filter(site=site, task_type=HaccpTaskType.CONTROL)
        kind = str(request.query_params.get("kind") or "").strip()
        if kind:
            qs = qs.filter(control_point__kind=kind)
        date_from = _safe_date(str(request.query_params.get("from", "")).strip())
        if date_from:
            qs = qs.filter(starts_at__date__gte=date_from - timedelta(days=1))
        date_to = _safe_date(str(request.query_params.get("to", "")).strip())
        if date_to:
            qs = qs.filter(starts_at__date__lte=date_to + timedelta(days=1))
        return Response({"results": [serialize_schedule(row) for row in qs[:500]]})

    @transaction.atomic
    def post(self, request):
        payload = request.data or {}
        site = _resolve_site(payload.get("site"), _organization_id_for_request(request))
        if not site:
            return Response({"detail": "Unknown site."}, status=status.HTTP_400_BAD_REQUEST)
        auth_error = _ensure_access(request, site, write=True)
        if auth_error:
            return auth_error
        point = ControlPoint.objects.filter(pk=payload.get("control_point"), site=site, is_active=True).first() if payload.get("control_point") else None
        if not point:
            return Response({"detail": "Unknown control point for this site."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            result, outcome = judge(point.kind, payload.get("result") or {})
        except InvalidResult as exc:
            return Response({"detail": str(exc), "code": "invalid_result"}, status=status.HTTP_400_BAD_REQUEST)
        user = request.user if getattr(request.user, "is_authenticated", False) else None
        now = timezone.now()
        record = HaccpSchedule.objects.create(
            site=site,
            task_type=HaccpTaskType.CONTROL,
            control_point=point,
            title=point.name,
            starts_at=now,
            status=HaccpScheduleStatus.DONE,
            completed_at=now,
            completed_by=user,
            result=result,
            outcome=outcome,
            metadata={"control_kind": point.kind},
        )
        if outcome == "nonconform":
            NonConformity.objects.create(
                site=site,
                source=NonConformitySource.CONTROL,
                schedule=record,
                title=point.name,
                opened_at=now,
                opened_by=user,
                metadata={"kind": f"{point.kind}_check", **result},
            )
        log_audit_event(
            action="CONTROL_RECORDED", request=request, site=site, object_type="HaccpSchedule",
            object_id=str(record.id), payload={"kind": point.kind, "point": point.name, **result, "outcome": outcome},
        )
        return Response(serialize_schedule(_schedule_queryset().get(pk=record.pk)), status=status.HTTP_201_CREATED)
