"""/.well-known/workeasy360-sso (connector 0.4.0, WorkEasy360 ADR-074).

WorkEasy360's Super Admin reads this document to register and activate EasyBook's sign-in automatically:
EasyBook's product code, client id, issuer, addresses and the PUBLIC half of its private_key_jwt key - never
the private key. A challenge is answered with a short proof signed by that key, so WorkEasy360 can tell the
application on this origin holds it.
"""

import jwt
from django.test import override_settings

from sso.tests.fakes import CLIENT_ID, ISSUER, KEY_ID, REDIRECT_URI
from sso.tests.test_sign_in import SignInTestCase

DOCUMENT = "/.well-known/workeasy360-sso"


class CompatibilityDocumentTests(SignInTestCase):
    def test_it_names_easybook_and_its_addresses(self):
        response = self.client.get(DOCUMENT)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn("no-store", response["Cache-Control"])
        body = response.json()
        self.assertEqual(body["schema"], "workeasy360-sso/1")
        self.assertEqual(body["product_code"], "easybook")
        self.assertEqual(body["client_id"], CLIENT_ID)
        self.assertEqual(body["issuer"], ISSUER)
        self.assertEqual(body["connector"]["version"], "0.4.0")
        self.assertEqual(body["token_endpoint_auth_method"], "private_key_jwt")
        self.assertEqual(body["redirect_uris"], [REDIRECT_URI])
        # The launch URL: the redirect URI's origin, EasyBook's front page (what WorkEasy360 registered).
        self.assertEqual(body["launch_url"], "https://book.workeasy360.test/")
        self.assertEqual(
            body["backchannel_logout_uri"],
            "https://book.workeasy360.test/api/v1/auth/workeasy360/backchannel-logout/",
        )

    def test_it_publishes_only_the_public_key(self):
        body = self.client.get(DOCUMENT).json()
        keys = body["jwks"]["keys"]
        self.assertEqual([key["kid"] for key in keys], [KEY_ID])
        for key in keys:
            for private_member in ("d", "p", "q", "dp", "dq", "qi"):
                self.assertNotIn(private_member, key)
        self.assertNotIn("PRIVATE KEY", self.client.get(DOCUMENT).content.decode())

    def test_a_challenge_is_answered_with_a_proof_signed_by_that_key(self):
        challenge = "c" * 43
        body = self.client.get(DOCUMENT, {"challenge": challenge}).json()
        header = jwt.get_unverified_header(body["proof"])
        self.assertEqual(header["typ"], "w360-sso-setup+jwt")
        self.assertEqual(header["kid"], KEY_ID)
        key = jwt.PyJWK(body["jwks"]["keys"][0]).key
        claims = jwt.decode(body["proof"], key, algorithms=[header["alg"]], audience=f"{ISSUER}/sso-setup")
        self.assertEqual(claims["nonce"], challenge)
        self.assertEqual(claims["iss"], CLIENT_ID)

    def test_a_malformed_challenge_is_refused(self):
        self.assertEqual(self.client.get(DOCUMENT, {"challenge": "short"}).status_code, 400)

    def test_it_is_served_without_a_session_even_when_sso_only(self):
        with override_settings(WORKEASY360_SSO_ONLY=True):
            self.assertEqual(self.client.get(DOCUMENT).status_code, 200)

    def test_it_can_be_switched_off(self):
        with override_settings(WORKEASY360_COMPATIBILITY_DOCUMENT=False):
            self.assertEqual(self.client.get(DOCUMENT).status_code, 404)

    def test_a_configured_launch_url_is_used(self):
        with override_settings(WORKEASY360_LAUNCH_URL="https://book.workeasy360.test/dashboard"):
            self.assertEqual(
                self.client.get(DOCUMENT).json()["launch_url"], "https://book.workeasy360.test/dashboard"
            )


class CompatibilityDocumentApiAddressTests(SignInTestCase):
    """The same document under /api/v1/, which the production edge routes to Django; the web app's
    /.well-known/workeasy360-sso relays it."""

    API_DOCUMENT = "/api/v1/auth/workeasy360/compatibility-document/"

    def test_it_is_the_same_document(self):
        self.assertEqual(self.client.get(self.API_DOCUMENT).json(), self.client.get(DOCUMENT).json())

    def test_it_is_public_even_when_sso_only(self):
        with override_settings(WORKEASY360_SSO_ONLY=True):
            response = self.client.get(self.API_DOCUMENT, {"challenge": "d" * 43})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn("proof", response.json())
        self.assertIn("no-store", response["Cache-Control"])
