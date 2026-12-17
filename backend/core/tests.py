from datetime import date
import uuid
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.authentication import _fetch_cookops_identity
from core.models import (
    Asset,
    AssetType,
    ColdPoint,
    ColdSector,
    HaccpSchedule,
    HaccpScheduleStatus,
    LabelPrintJob,
    LabelProfile,
    Lot,
    LotEvent,
    LotEventType,
    LotStatus,
    Membership,
    MembershipRole,
    OcrJob,
    OcrJobStatus,
    OcrValidationStatus,
    Organization,
    Site,
    TemperatureRegister,
    TemperatureReading,
    TemperatureDeviceType,
)

User = get_user_model()


class CookOpsFederatedAuthenticationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.cookops_organization_id = uuid.uuid4()
        self.organization = Organization.objects.create(
            cookops_id=self.cookops_organization_id,
            name="Tenant A",
            slug="tenant-a",
        )
        self.other_organization = Organization.objects.create(
            cookops_id=uuid.uuid4(),
            name="Tenant B",
            slug="tenant-b",
        )
        self.site = Site.objects.create(organization=self.organization, code="SITE-A", name="Site A")
        self.other_site = Site.objects.create(organization=self.other_organization, code="SITE-B", name="Site B")
        self.identity = {
            "authenticated": True,
            "organization": {
                "id": str(self.cookops_organization_id),
                "name": self.organization.name,
                "slug": self.organization.slug,
            },
            "role": "owner",
            "kind": "personal",
            "user": {
                "id": 42,
                "email": "owner@example.com",
                "name": "Owner Example",
            },
        }
        self.client.credentials(HTTP_AUTHORIZATION="Bearer cookops-session")

    @override_settings(COOKOPS_AUTH_BASE_URL="https://cookops.test/api/v1")
    @patch("core.authentication.urlrequest.urlopen")
    def test_identity_check_identifies_traccia_backend(self, urlopen_mock):
        urlopen_mock.return_value.__enter__.return_value.read.return_value = b'{"authenticated": true}'

        _fetch_cookops_identity("unique-session-token")

        outbound_request = urlopen_mock.call_args.args[0]
        self.assertEqual(outbound_request.get_header("User-agent"), "Traccia-Backend/1.0")

    @patch("core.authentication._fetch_cookops_identity")
    def test_profile_only_lists_sites_from_session_organization(self, identity_mock):
        identity_mock.return_value = self.identity

        response = self.client.get("/api/auth/me")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["organization_id"], str(self.organization.id))
        self.assertEqual(
            [row["site_code"] for row in response.json()["memberships"]],
            [self.site.code],
        )

    @patch("core.authentication._fetch_cookops_identity")
    def test_session_cannot_read_another_organization_site(self, identity_mock):
        identity_mock.return_value = self.identity

        response = self.client.get(f"/api/cold-sectors?site_code={self.other_site.code}")

        self.assertEqual(response.status_code, 403)

    @patch("core.authentication._fetch_cookops_identity")
    def test_haccp_site_list_is_scoped_without_local_membership(self, identity_mock):
        identity_mock.return_value = self.identity

        response = self.client.get("/api/v1/haccp/sites/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            [row["code"] for row in response.json()["results"]],
            [self.site.code],
        )


@override_settings(INTERNAL_API_KEY="test-haccp-key")
class HaccpApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.organization = Organization.objects.create(name="Test organization", slug="test-organization")
        self.client.credentials(
            HTTP_X_API_KEY="test-haccp-key",
            HTTP_X_ORGANIZATION_ID=str(self.organization.id),
        )
        self.external_site_id = uuid.uuid4()
        self.site = Site.objects.create(
            organization=self.organization,
            external_id=self.external_site_id,
            code="MAIN",
            name="Main Site",
        )

    def test_reports_download_with_file_accept_headers(self):
        user = User.objects.create_user(username="report-reader", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)
        for path, mime in (
            ("/api/reports/lots.csv", "text/csv"),
            ("/api/reports/lots.pdf", "application/pdf"),
            ("/api/reports/temperatures.csv", "text/csv"),
        ):
            resp = self.client.get(path, {"site_code": self.site.code}, HTTP_ACCEPT=mime)
            self.assertEqual(resp.status_code, 200, f"{path}: {resp.status_code}")

    def test_schedule_list_can_be_limited_to_a_date_window(self):
        for day in ("2026-11-01", "2026-12-07", "2026-12-08", "2027-02-01"):
            resp = self.client.post(
                "/api/v1/haccp/schedules/",
                {"site": str(self.external_site_id), "task_type": "cleaning", "title": day, "starts_at": f"{day}T08:00:00Z"},
                format="json",
            )
            self.assertEqual(resp.status_code, 201, resp.content)

        resp = self.client.get(
            "/api/v1/haccp/schedules/",
            {"site": str(self.external_site_id), "task_type": "cleaning", "from": "2026-12-07", "to": "2026-12-31"},
        )
        self.assertEqual(sorted(row["title"] for row in resp.json()["results"]), ["2026-12-07", "2026-12-08"])

        resp = self.client.get("/api/v1/haccp/schedules/", {"site": str(self.external_site_id), "from": "not-a-date"})
        self.assertEqual(len(resp.json()["results"]), 4)

    def test_service_api_key_requires_organization_scope(self):
        self.client.credentials(HTTP_X_API_KEY="test-haccp-key")

        response = self.client.get("/api/v1/haccp/sites/")

        self.assertEqual(response.status_code, 403)

    def test_service_api_key_cannot_claim_legacy_data_with_unknown_organization(self):
        self.client.credentials(
            HTTP_X_API_KEY="test-haccp-key",
            HTTP_X_ORGANIZATION_ID=str(uuid.uuid4()),
        )

        response = self.client.get("/api/v1/haccp/sites/")

        self.assertEqual(response.status_code, 403)
        self.assertIsNone(Organization.objects.get(slug="chefside-history").cookops_id)

    def test_capture_label_upload_only_creates_asset(self):
        user = User.objects.create_user(username="capture-op", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)

        payload = {
            "site_code": self.site.code,
            "file_name": "capture.jpg",
            "file_mime_type": "image/jpeg",
            "file_b64": "aGVsbG8=",
        }
        resp = self.client.post("/api/capture/label-photo", payload, format="json")

        self.assertEqual(resp.status_code, 201)
        body = resp.json()
        self.assertIn("asset", body)
        self.assertTrue(body["asset"]["drive_file_id"])
        self.assertEqual(Asset.objects.count(), 1)
        self.assertEqual(Lot.objects.count(), 0)
        self.assertEqual(OcrJob.objects.count(), 0)
        asset = Asset.objects.get()
        self.assertEqual(asset.lot, None)
        self.assertEqual(asset.metadata.get("capture_mode"), "continuous_camera")


    def test_done_schedule_records_who_validated_it(self):
        user = User.objects.create_user(username="cleaning-op", password="test123", first_name="Marco", last_name="Rossi")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        row = HaccpSchedule.objects.create(
            site=self.site,
            task_type="cleaning",
            title="Plan de travail · Nettoyage",
            starts_at=timezone.now(),
            metadata={"cleaning_steps": ["Laver", "Rincer"]},
        )
        self.client.force_authenticate(user=user)
        url = f"/api/v1/haccp/schedules/{row.id}/"
        # A name sent by the client is ignored: only the session counts.
        resp = self.client.patch(url, {"status": "done", "completed_by": "Someone else"}, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["completed_by_name"], "Marco Rossi")
        row.refresh_from_db()
        self.assertEqual(row.completed_by, user)
        self.assertEqual(row.metadata["cleaning_steps"], ["Laver", "Rincer"])
        listed = self.client.get(f"/api/v1/haccp/schedules/?site={self.site.id}&task_type=cleaning").json()["results"]
        self.assertEqual(listed[0]["completed_by_name"], "Marco Rossi")
        # Reopened: no longer done, nobody completed it.
        resp = self.client.patch(url, {"status": "planned"}, format="json")
        self.assertIsNone(resp.json()["completed_by_name"])
        # Done through the integration key (CookOps office validation): no person recorded.
        self.client.force_authenticate(user=None)
        self.client.credentials(HTTP_X_API_KEY="test-haccp-key", HTTP_X_ORGANIZATION_ID=str(self.organization.id))
        resp = self.client.patch(url, {"status": "done"}, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIsNone(resp.json()["completed_by_name"])

    def test_sync_endpoints_and_schedule_crud(self):
        sector_external_id = uuid.uuid4()
        point_external_id = uuid.uuid4()

        resp = self.client.post(
            "/api/v1/haccp/sectors/sync/",
            {
                "sectors": [
                    {
                        "external_id": str(sector_external_id),
                        "external_code": "restaurant",
                        "site": str(self.external_site_id),
                        "name": "Restaurant",
                        "sort_order": 1,
                        "is_active": True,
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        sector = ColdSector.objects.get(external_id=sector_external_id)
        self.assertEqual(sector.name, "Restaurant")

        resp = self.client.post(
            "/api/v1/haccp/cold-points/sync/",
            {
                "cold_points": [
                    {
                        "external_id": str(point_external_id),
                        "external_code": "frigo-1",
                        "site": str(self.external_site_id),
                        "sector": str(sector_external_id),
                        "name": "Frigo 1",
                        "equipment_type": "FRIDGE",
                        "sort_order": 1,
                        "min_temp_celsius": "0.00",
                        "max_temp_celsius": "4.00",
                        "is_active": True,
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        point = ColdPoint.objects.get(external_id=point_external_id)
        self.assertEqual(point.name, "Frigo 1")

        resp = self.client.patch(
            f"/api/v1/haccp/sectors/{sector.id}/",
            {"name": "Garage", "is_active": True},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        sector.refresh_from_db()
        self.assertEqual(sector.name, "Garage")

        resp = self.client.patch(
            f"/api/v1/haccp/cold-points/{point.id}/",
            {"name": "Cella centrale", "equipment_type": "COLD_ROOM"},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        point.refresh_from_db()
        self.assertEqual(point.name, "Cella centrale")
        self.assertEqual(point.device_type, "COLD_ROOM")

        TemperatureReading.objects.create(
            site=self.site,
            register=TemperatureRegister.objects.get(sector=sector),
            cold_point=point,
            device_type=TemperatureDeviceType.COLD_ROOM,
            device_label="Camera 1",
            reference_temperature_celsius="3.00",
            temperature_celsius="2.40",
            source="camera_upload",
            confidence="0.91",
            observed_at=timezone.now(),
        )

        resp = self.client.get(f"/api/v1/haccp/temperature-readings/?site={self.external_site_id}&limit=10")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["results"]), 1)
        self.assertEqual(resp.json()["results"][0]["cold_point_name"], "Cella centrale")

        schedule_id = uuid.uuid4()
        starts_at = timezone.now().replace(microsecond=0)
        resp = self.client.post(
            "/api/v1/haccp/schedules/",
            {
                "id": str(schedule_id),
                "site": str(self.external_site_id),
                "task_type": "temperature_register",
                "title": "Controllo celle mattino",
                "sector": str(sector_external_id),
                "cold_point": str(point_external_id),
                "starts_at": starts_at.isoformat(),
                "status": "planned",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 201)
        row = HaccpSchedule.objects.get(id=schedule_id)
        self.assertEqual(row.cold_point_id, point.id)

        resp = self.client.get(f"/api/v1/haccp/schedules/?site={self.external_site_id}&task_type=temperature_register")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["results"]), 1)

        resp = self.client.patch(
            f"/api/v1/haccp/schedules/{schedule_id}/",
            {"status": "done"},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        row.refresh_from_db()
        self.assertEqual(row.status, HaccpScheduleStatus.DONE)
        self.assertIsNotNone(row.completed_at)

        resp = self.client.delete(f"/api/v1/haccp/schedules/{schedule_id}/")
        self.assertEqual(resp.status_code, 204)
        self.assertFalse(HaccpSchedule.objects.filter(id=schedule_id).exists())

        resp = self.client.delete(f"/api/v1/haccp/cold-points/{point.id}/")
        self.assertEqual(resp.status_code, 204)
        self.assertFalse(ColdPoint.objects.filter(id=point.id).exists())

        resp = self.client.delete(f"/api/v1/haccp/sectors/{sector.id}/")
        self.assertEqual(resp.status_code, 204)
        self.assertFalse(ColdSector.objects.filter(id=sector.id).exists())

    def test_traceability_validation_upsert_creates_active_lot_and_alerts(self):
        resp = self.client.post(
            "/api/v1/haccp/traceability-validations/",
            {
                "site": str(self.external_site_id),
                "source_document_id": str(uuid.uuid4()),
                "source_document_filename": "capture.jpg",
                "supplier_name": "ATSCASH",
                "supplier_lot_code": "LOT-TRACE-001",
                "product_guess": "Jaune d'oeuf cocotine",
                "quantity_value": "2.000",
                "quantity_unit": "l",
                "dlc_date": str(timezone.localdate()),
                "category": "bof",
                "corrected_payload": {"product_guess": "Jaune d'oeuf cocotine"},
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 201)
        lot = Lot.objects.get(supplier_lot_code="LOT-TRACE-001")
        self.assertEqual(lot.status, LotStatus.ACTIVE)
        self.assertEqual(str(lot.quantity_value), "2.000")
        self.assertEqual(lot.quantity_unit, "l")
        self.assertEqual(lot.category_snapshot, "bof")
        self.assertEqual(lot.ai_payload["source_document_filename"], "capture.jpg")
        self.assertEqual(lot.ai_payload["product_guess"], "Jaune d'oeuf cocotine")
        self.assertGreaterEqual(lot.alerts.count(), 1)

    @patch("core.haccp_views.download_from_drive", return_value=(b"image-bytes", "image/jpeg"))
    def test_haccp_asset_list_and_download(self, _download_mock):
        asset = Asset.objects.create(
            site=self.site,
            asset_type=AssetType.PHOTO_LABEL,
            file_name="capture-001.jpg",
            drive_file_id="drive-file-001",
            drive_link="https://drive.example/001",
            mime_type="image/jpeg",
            sha256="sha-001",
            metadata={"capture_mode": "continuous_camera"},
        )

        resp = self.client.get(f"/api/v1/haccp/assets/?site={self.external_site_id}&asset_type=PHOTO_LABEL&limit=10")
        self.assertEqual(resp.status_code, 200)
        rows = resp.json()["results"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], str(asset.id))
        self.assertEqual(rows[0]["drive_file_id"], "drive-file-001")

        resp = self.client.get(f"/api/v1/haccp/assets/{asset.id}/download/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.content, b"image-bytes")
        self.assertEqual(resp["Content-Type"], "image/jpeg")
        self.assertEqual(resp["X-Drive-File-Id"], "drive-file-001")

    def test_alerts_include_expired_lots_until_they_are_resolved(self):
        user = User.objects.create_user(username="alert-op", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)

        expired_lot = Lot.objects.create(
            site=self.site,
            internal_lot_code="MAIN-20260317-0001",
            supplier_name="Supplier",
            received_date=timezone.localdate(),
            dlc_date=timezone.localdate() - timezone.timedelta(days=1),
            status=LotStatus.ACTIVE,
        )
        expired_lot.schedule_expiry_alerts()

        today_lot = Lot.objects.create(
            site=self.site,
            internal_lot_code="MAIN-20260317-0002",
            supplier_name="Supplier",
            received_date=timezone.localdate(),
            dlc_date=timezone.localdate(),
            status=LotStatus.ACTIVE,
        )
        today_lot.schedule_expiry_alerts()

        resp = self.client.get(f"/api/alerts?site_code={self.site.code}")

        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(len(payload), 2)
        self.assertEqual(payload[0]["lot_code"], expired_lot.internal_lot_code)
        self.assertEqual(payload[1]["lot_code"], today_lot.internal_lot_code)
        self.assertEqual(payload[0]["alert_type"], "EXPIRED")
        self.assertLess(payload[0]["days_to_expiry"], 0)

    def test_resolving_latest_alert_hides_lot_even_if_older_alerts_exist(self):
        user = User.objects.create_user(username="alert-manager", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.MANAGER)
        self.client.force_authenticate(user=user)

        lot = Lot.objects.create(
            site=self.site,
            internal_lot_code="MAIN-20260317-0003",
            supplier_name="Supplier",
            received_date=timezone.localdate(),
            dlc_date=timezone.localdate(),
            status=LotStatus.ACTIVE,
        )
        lot.schedule_expiry_alerts()

        initial_resp = self.client.get(f"/api/alerts?site_code={self.site.code}")
        self.assertEqual(initial_resp.status_code, 200)
        initial_payload = initial_resp.json()
        self.assertEqual(len(initial_payload), 1)
        self.assertEqual(initial_payload[0]["alert_type"], "EXPIRED")

        latest_alert = lot.alerts.order_by("-trigger_at", "-id").first()
        self.assertIsNotNone(latest_alert)

        resolve_resp = self.client.post(
            f"/api/alerts/{latest_alert.id}/status",
            {"status": "RESOLVED", "resolved_reason": "DISCARDED"},
            format="json",
        )
        self.assertEqual(resolve_resp.status_code, 200)
        latest_alert.refresh_from_db()
        self.assertEqual(latest_alert.resolved_reason, "DISCARDED")
        self.assertIsNotNone(latest_alert.resolved_at)

        refreshed_resp = self.client.get(f"/api/alerts?site_code={self.site.code}")
        self.assertEqual(refreshed_resp.status_code, 200)
        self.assertEqual(refreshed_resp.json(), [])

    def test_resolving_alert_requires_reason(self):
        user = User.objects.create_user(username="alert-chef", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.CHEF)
        self.client.force_authenticate(user=user)

        lot = Lot.objects.create(
            site=self.site,
            internal_lot_code="MAIN-20260317-0004",
            supplier_name="Supplier",
            received_date=timezone.localdate(),
            dlc_date=timezone.localdate(),
            status=LotStatus.ACTIVE,
        )
        lot.schedule_expiry_alerts()
        latest_alert = lot.alerts.order_by("-trigger_at", "-id").first()
        self.assertIsNotNone(latest_alert)

        resp = self.client.post(
            f"/api/alerts/{latest_alert.id}/status",
            {"status": "RESOLVED"},
            format="json",
        )

        self.assertEqual(resp.status_code, 400)
        self.assertIn("resolved_reason", resp.json())


    def test_ocr_queue_and_validate(self):
        lot = Lot.objects.create(
            site=self.site,
            internal_lot_code="MAIN-20260312-0001",
            supplier_name="Supplier",
            received_date=date(2026, 3, 12),
            status=LotStatus.DRAFT,
            ai_payload={"product_guess": "Fish Burger"},
        )
        asset = Asset.objects.create(
            site=self.site,
            lot=lot,
            asset_type=AssetType.PHOTO_LABEL,
            file_name="ocr_doc.pdf",
            drive_file_id="drive-1",
            drive_link="https://example.com/doc.pdf",
            mime_type="application/pdf",
            sha256="abc",
        )
        job = OcrJob.objects.create(
            site=self.site,
            asset=asset,
            lot=lot,
            status=OcrJobStatus.DONE,
            result={"product_guess": "Fish Burger", "confidence": 0.91},
        )

        resp = self.client.get(f"/api/v1/haccp/ocr-results/?site={self.external_site_id}&limit=20")
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()["results"]
        self.assertEqual(len(payload), 1)
        self.assertEqual(payload[0]["document_id"], str(lot.id))
        self.assertEqual(payload[0]["validation_status"], OcrValidationStatus.PENDING)

        resp = self.client.post(
            f"/api/v1/haccp/ocr-results/{lot.id}/validate/",
            {"status": "validated", "corrected_payload": {"product_guess": "Burger Fishcake"}, "notes": "checked"},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        job.refresh_from_db()
        lot.refresh_from_db()
        self.assertEqual(job.validation_status, OcrValidationStatus.VALIDATED)
        self.assertEqual(job.corrected_payload["product_guess"], "Burger Fishcake")
        self.assertEqual(lot.ai_payload["validation_status"], "validated")

    def test_lifecycle_events_adapter(self):
        lot = Lot.objects.create(
            site=self.site,
            internal_lot_code="MAIN-20260312-0002",
            supplier_name="Supplier",
            supplier_lot_code="SUP-LOT-1",
            quantity_value="4.000",
            quantity_unit="kg",
            received_date=date(2026, 3, 12),
            status=LotStatus.ACTIVE,
            ai_payload={"product_guess": "Canard"},
        )
        event = LotEvent.objects.create(
            lot=lot,
            event_type=LotEventType.CREATED,
            event_time=timezone.now(),
            quantity_delta="4.000",
            data={},
        )

        resp = self.client.get(f"/api/v1/haccp/lifecycle-events/?site={self.external_site_id}&limit=20")
        self.assertEqual(resp.status_code, 200)
        rows = resp.json()["results"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["event_id"], str(event.id))
        self.assertEqual(rows[0]["lot"]["supplier_lot_code"], "SUP-LOT-1")
        self.assertEqual(rows[0]["qty_unit"], "kg")

    def test_haccp_label_profile_and_session_adapter(self):
        resp = self.client.post(
            "/api/v1/haccp/label-profiles/",
            {
                "site": str(self.external_site_id),
                "name": "Supreme poulet",
                "category": "Carni",
                "template_type": "TRANSFORMATION",
                "shelf_life_value": 3,
                "shelf_life_unit": "days",
                "packaging": "sottovuoto",
                "storage_hint": "0/+3 C",
                "allergens_text": "Lait",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 201)
        payload = resp.json()
        self.assertEqual(payload["name"], "Supreme poulet")
        self.assertEqual(payload["category"], "Carni")
        profile = LabelProfile.objects.get(name="Supreme poulet")

        resp = self.client.get(f"/api/v1/haccp/label-profiles/?site={self.external_site_id}")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["results"]), 1)

        resp = self.client.post(
            "/api/v1/haccp/label-sessions/",
            {
                "site": str(self.external_site_id),
                "profile_id": str(profile.id),
                "quantity": 12,
                "source_lot_code": "MAIN-LOT-01",
                "status": "planned",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["profile_name"], "Supreme poulet")
        self.assertEqual(resp.json()["quantity"], 12)
        self.assertEqual(LabelPrintJob.objects.count(), 1)

        resp = self.client.get(f"/api/v1/haccp/label-sessions/?site={self.external_site_id}")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["results"]), 1)

    def test_reconcile_identical_defaults_stock_unit_to_pc_for_packaged_items(self):
        user = User.objects.create_user(username="reconcile-op", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)

        resp = self.client.post(
            "/api/lots/reconcile-identical",
            {
                "site_code": self.site.code,
                "supplier_name": "ATSCASH",
                "supplier_lot_code": "LOT-RIZ-1",
                "dlc_date": "2026-06-30",
                "quantity_value": "1.000",
                "quantity_unit": "kg",
                "package_count": 1,
                "critical_attributes": {"raw_name": "5KG RIZ BASMATI DAAWAT"},
                "document_lines": [
                    {
                        "document_type": "INVOICE",
                        "document_number": "FAC-001",
                        "line_ref": "1",
                        "qty_value": "1.000",
                        "qty_unit": "kg",
                        "rationale": {"raw_name": "5KG RIZ BASMATI DAAWAT"},
                    }
                ],
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 201)
        lot = Lot.objects.get(supplier_lot_code="LOT-RIZ-1")
        self.assertEqual(lot.quantity_unit, "pc")
        self.assertEqual(resp.json()["quantity_unit"], "pc")

    def test_reconcile_identical_keeps_weight_unit_for_true_weight_quantity(self):
        user = User.objects.create_user(username="reconcile-chef", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.CHEF)
        self.client.force_authenticate(user=user)

        resp = self.client.post(
            "/api/lots/reconcile-identical",
            {
                "site_code": self.site.code,
                "supplier_name": "ATSCASH",
                "supplier_lot_code": "LOT-PDT-1",
                "dlc_date": "2026-06-30",
                "quantity_value": "10.000",
                "quantity_unit": "kg",
                "package_count": 1,
                "critical_attributes": {"raw_name": "SAC POMMES DE TERRE 10KG"},
                "document_lines": [
                    {
                        "document_type": "INVOICE",
                        "document_number": "FAC-002",
                        "line_ref": "1",
                        "qty_value": "10.000",
                        "qty_unit": "kg",
                        "rationale": {"raw_name": "SAC POMMES DE TERRE 10KG"},
                    }
                ],
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 201)
        lot = Lot.objects.get(supplier_lot_code="LOT-PDT-1")
        self.assertEqual(lot.quantity_unit, "kg")

    def test_me_returns_all_sites_for_superuser(self):
        Site.objects.create(code="SECOND", name="Second Site")
        user = User.objects.create_user(username="super", password="test123")
        user.is_staff = True
        user.is_superuser = True
        user.save()
        self.client.force_authenticate(user=user)

        resp = self.client.get("/api/auth/me")

        self.assertEqual(resp.status_code, 200)
        memberships = resp.json()["memberships"]
        site_codes = {row["site_code"] for row in memberships}
        self.assertIn("MAIN", site_codes)
        self.assertIn("SECOND", site_codes)

    def test_label_profile_category_roundtrip(self):
        user = User.objects.create_user(username="manager", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.MANAGER)
        self.client.force_authenticate(user=user)

        resp = self.client.post(
            "/api/labels/profiles",
            {
                "site_code": self.site.code,
                "name": "Sauce vierge",
                "category": "Salse",
                "template_type": "PREPARATION",
                "shelf_life_value": 3,
                "shelf_life_unit": "days",
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["category"], "Salse")

        resp = self.client.get("/api/labels/profiles", {"site_code": self.site.code})

        self.assertEqual(resp.status_code, 200)
        rows = resp.json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["name"], "Sauce vierge")
        self.assertEqual(rows[0]["category"], "Salse")

    def test_temperature_list_normalizes_unit_to_celsius(self):
        user = User.objects.create_user(username="operator", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)
        TemperatureReading.objects.create(
            site=self.site,
            device_type=TemperatureDeviceType.FRIDGE,
            device_label="Frigo 1",
            temperature_celsius="4.00",
            unit="celsius",
        )

        resp = self.client.get("/api/temperatures", {"site_code": self.site.code, "limit": 20})

        self.assertEqual(resp.status_code, 200)
        rows = resp.json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["unit"], "C")

    @override_settings(COOKOPS_API_BASE_URL="")
    def test_inventory_sectors_returns_503_when_cookops_is_not_configured(self):
        user = User.objects.create_user(username="inventory-op", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)

        resp = self.client.get("/api/inventory/sectors", {"site_code": self.site.code})

        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["detail"], "COOKOPS_API_BASE_URL is not configured.")

    @patch("core.cookops_inventory_views._cookops_request_json")
    def test_inventory_sectors_returns_502_for_malformed_cookops_sites_payload(self, cookops_mock):
        user = User.objects.create_user(username="inventory-chef", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.CHEF)
        self.client.force_authenticate(user=user)
        cookops_mock.return_value = (200, ["bad-row"])

        resp = self.client.get("/api/inventory/sectors", {"site_code": self.site.code})

        self.assertEqual(resp.status_code, 502)
        self.assertEqual(resp.json()["detail"], "Invalid CookOps sites payload.")

    @patch("core.cookops_inventory_views._cookops_request_json")
    def test_inventory_sectors_proxies_cookops_rows(self, cookops_mock):
        user = User.objects.create_user(username="inventory-manager", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.MANAGER)
        self.client.force_authenticate(user=user)
        cookops_mock.side_effect = [
            (200, [{"id": "cookops-site-1", "code": self.site.code}]),
            (200, [{"id": "sector-1", "name": "Cuisine"}]),
        ]

        resp = self.client.get("/api/inventory/sectors", {"site_code": self.site.code})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), [{"id": "sector-1", "name": "Cuisine"}])

    @patch("core.cookops_inventory_views._cookops_request_json")
    def test_inventory_suggestions_proxies_cookops(self, cookops_mock):
        user = User.objects.create_user(username="inventory-counter", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)
        session_id = "11111111-1111-1111-1111-111111111111"
        cookops_mock.return_value = (200, {"previous_session": None, "by_point": {}, "unplaced": []})

        resp = self.client.get(f"/api/inventory/sessions/{session_id}/suggestions", {"site_code": self.site.code})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(cookops_mock.call_args.args[:2], ("GET", f"/api/v1/inventory/sessions/{session_id}/suggestions/"))

    @patch("core.cookops_inventory_views._cookops_request_json")
    def test_inventory_line_delete_proxies_cookops(self, cookops_mock):
        user = User.objects.create_user(username="inventory-fixer", password="test123")
        Membership.objects.create(user=user, site=self.site, role=MembershipRole.OPERATOR)
        self.client.force_authenticate(user=user)
        session_id = "11111111-1111-1111-1111-111111111111"
        line_id = "22222222-2222-2222-2222-222222222222"
        cookops_mock.return_value = (204, {})

        resp = self.client.delete(f"/api/inventory/sessions/{session_id}/lines/{line_id}?site_code={self.site.code}")

        self.assertEqual(resp.status_code, 204)
        self.assertEqual(cookops_mock.call_args.args[:2], ("DELETE", f"/api/v1/inventory/sessions/{session_id}/lines/{line_id}/"))

    @override_settings(COOKOPS_API_BASE_URL="cookops-production.up.railway.app")
    def test_cookops_base_url_adds_https_when_scheme_is_missing(self):
        from core.cookops_inventory_views import _cookops_base_url

        self.assertEqual(_cookops_base_url(), "https://cookops-production.up.railway.app")


class NonConformityTests(TestCase):
    def setUp(self):
        from .models import ColdSector

        self.client = APIClient()
        self.organization = Organization.objects.create(name="NC org", slug="nc-org")
        self.site = Site.objects.create(organization=self.organization, code="NC", name="NC site")
        sector = ColdSector.objects.create(site=self.site, name="Cuisine")
        self.point = ColdPoint.objects.create(
            site=self.site, sector=sector, name="Frigo 1", device_type="FRIDGE", min_temp_celsius=0, max_temp_celsius=4
        )
        self.cook = self._user("cook", MembershipRole.OPERATOR, "Marco", "Rossi")
        self.chef = self._user("chef", MembershipRole.MANAGER, "Michele", "Valsania")

    def _user(self, username, role, first, last):
        user = User.objects.create_user(username=username, password="x", first_name=first, last_name=last)
        Membership.objects.create(user=user, site=self.site, role=role)
        return user

    def _reading(self, value, action=""):
        self.client.force_authenticate(user=self.cook)
        return self.client.post(
            "/api/temperatures/confirm",
            {
                "site_code": "NC",
                "cold_point_id": str(self.point.id),
                "confirmed_temperature_celsius": value,
                "source": "MANUAL_PRESET",
                "corrective_action": action,
            },
            format="json",
        )

    def _list(self, status_filter="todo"):
        return self.client.get(f"/api/v1/haccp/non-conformities/?site=NC&status={status_filter}").json()["results"]

    def test_reading_in_limits_opens_nothing(self):
        self.assertEqual(self._reading("3.0").status_code, 201)
        self.assertEqual(self._list(), [])

    def test_reading_out_of_limits_opens_one_with_the_phone_action(self):
        self.assertEqual(self._reading("9.5", "Produits déplacés en chambre froide").status_code, 201)
        rows = self._list()
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual((row["source"], row["status"], row["title"]), ("temperature", "open", "Frigo 1"))
        self.assertEqual(row["immediate_action"], "Produits déplacés en chambre froide")
        self.assertEqual(row["metadata"]["temperature_celsius"], "9.50")
        self.assertEqual(row["opened_by_name"], "Marco Rossi")

    def test_close_then_verify_by_a_manager_only(self):
        self._reading("9.5")
        nc_id = self._list()[0]["id"]
        url = f"/api/v1/haccp/non-conformities/{nc_id}/"
        # The cook cannot close.
        self.assertEqual(self.client.patch(url, {"action": "close", "corrective_action": "x"}, format="json").status_code, 403)
        self.client.force_authenticate(user=self.chef)
        self.assertEqual(self.client.patch(url, {"action": "verify"}, format="json").json()["code"], "not_closed")
        self.assertEqual(self.client.patch(url, {"action": "close"}, format="json").json()["code"], "corrective_required")
        closed = self.client.patch(
            url, {"action": "close", "root_cause": "Joint de porte usé", "corrective_action": "Joint remplacé"}, format="json"
        ).json()
        self.assertEqual((closed["status"], closed["closed_by_name"]), ("closed", "Michele Valsania"))
        verified = self.client.patch(url, {"action": "verify", "verification_note": "Relevés OK 3 jours"}, format="json").json()
        self.assertEqual(verified["status"], "verified")
        self.assertEqual(self._list(), [])
        self.assertEqual(len(self._list("all")), 1)
        reopened = self.client.patch(url, {"action": "reopen"}, format="json").json()
        self.assertEqual((reopened["status"], reopened["verified_at"]), ("open", None))

    def test_manual_report_for_a_cleaning(self):
        self.client.force_authenticate(user=self.cook)
        response = self.client.post(
            "/api/v1/haccp/non-conformities/",
            {"site": "NC", "source": "cleaning", "title": "Plancha non nettoyée", "description": "Dégraissant épuisé"},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["source"], "cleaning")

    @override_settings(INTERNAL_API_KEY="nc-key")
    def test_cookops_closes_and_names_the_person(self):
        self._reading("9.5")
        nc_id = self._list()[0]["id"]
        self.client.force_authenticate(user=None)
        self.client.credentials(HTTP_X_API_KEY="nc-key", HTTP_X_ORGANIZATION_ID=str(self.organization.id))
        closed = self.client.patch(
            f"/api/v1/haccp/non-conformities/{nc_id}/",
            {"action": "close", "corrective_action": "Joint remplacé", "actor_name": "Michele Valsania"},
            format="json",
        ).json()
        self.assertEqual(closed["closed_by_name"], "Michele Valsania")
        other = Organization.objects.create(name="O2", slug="o2")
        self.client.credentials(HTTP_X_API_KEY="nc-key", HTTP_X_ORGANIZATION_ID=str(other.id))
        self.assertEqual(
            self.client.patch(f"/api/v1/haccp/non-conformities/{nc_id}/", {"action": "verify"}, format="json").status_code, 403
        )

    def test_other_organization_sees_nothing(self):
        self._reading("9.5")
        other_org = Organization.objects.create(name="Other", slug="other")
        Site.objects.create(organization=other_org, code="OT", name="Other site")
        stranger = User.objects.create_user(username="stranger", password="x")
        self.client.force_authenticate(user=stranger)
        self.assertEqual(self.client.get("/api/v1/haccp/non-conformities/?site=NC").status_code, 403)


class OilControlTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.organization = Organization.objects.create(name="Oil org", slug="oil-org")
        self.site = Site.objects.create(organization=self.organization, code="OIL", name="Oil site")
        self.cook = User.objects.create_user(username="cook-oil", password="x", first_name="Marco", last_name="Rossi")
        Membership.objects.create(user=self.cook, site=self.site, role=MembershipRole.OPERATOR)
        self.chef = User.objects.create_user(username="chef-oil", password="x")
        Membership.objects.create(user=self.chef, site=self.site, role=MembershipRole.MANAGER)

    def _fryer(self, name="Friteuse 1"):
        self.client.force_authenticate(user=self.chef)
        return self.client.post("/api/v1/haccp/control-points/", {"site": "OIL", "kind": "oil", "name": name}, format="json")

    def _check(self, point_id, level, action="none"):
        self.client.force_authenticate(user=self.cook)
        return self.client.post(
            "/api/v1/haccp/controls/",
            {"site": "OIL", "control_point": point_id, "result": {"level": level, "action": action}},
            format="json",
        )

    def _ncs(self):
        self.client.force_authenticate(user=self.chef)
        return self.client.get("/api/v1/haccp/non-conformities/?site=OIL").json()["results"]

    def test_only_managers_add_fryers(self):
        self.client.force_authenticate(user=self.cook)
        refused = self.client.post("/api/v1/haccp/control-points/", {"site": "OIL", "kind": "oil", "name": "F"}, format="json")
        self.assertEqual(refused.status_code, 403)
        self.assertEqual(self._fryer().status_code, 201)

    def test_outcomes_follow_the_chef_rules(self):
        point = self._fryer().json()["id"]
        cases = [("green", "none", "ok"), ("orange", "filtered", "warning"), ("red", "changed", "ok"), ("red", "filtered", "nonconform")]
        for level, action, expected in cases:
            response = self._check(point, level, action)
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()["outcome"], expected, (level, action))
            self.assertEqual(response.json()["completed_by_name"], "Marco Rossi")
        ncs = self._ncs()
        self.assertEqual(len(ncs), 1)
        self.assertEqual((ncs[0]["source"], ncs[0]["metadata"]["level"], ncs[0]["metadata"]["action"]), ("control", "red", "filtered"))

    def test_invalid_values_and_hidden_fryers_are_refused(self):
        point = self._fryer().json()["id"]
        self.assertEqual(self._check(point, "blue").json()["code"], "invalid_result")
        self.client.force_authenticate(user=self.chef)
        self.client.patch(f"/api/v1/haccp/control-points/{point}/", {"is_active": False}, format="json")
        self.assertEqual(self._check(point, "green").status_code, 400)
        listed = self.client.get("/api/v1/haccp/control-points/?site=OIL&kind=oil").json()["results"]
        self.assertEqual(listed, [])

    def test_records_list_and_isolation(self):
        point = self._fryer().json()["id"]
        self._check(point, "green")
        rows = self.client.get("/api/v1/haccp/controls/?site=OIL&kind=oil").json()["results"]
        self.assertEqual([(r["control_point_label"], r["result"]["level"]) for r in rows], [("Friteuse 1", "green")])
        stranger = User.objects.create_user(username="stranger-oil", password="x")
        self.client.force_authenticate(user=stranger)
        self.assertEqual(self.client.get("/api/v1/haccp/controls/?site=OIL").status_code, 403)
