/*
 * The C2PA signing facts that the delivery tools, the wrap report and the doctor share. Browser
 * safe: no Node imports.
 */

/**
 * What the studio says wherever a C2PA label is, or will be, signed with c2patool's built-in test
 * certificate, which C2PA validators report as untrusted (`signingCredential.untrusted`).
 */
export const TEST_CERTIFICATE_NOTICE =
  'C2PA labels use a test certificate; set c2pa_signing (sign_cert, private_key) in the studio home settings.json to sign with your own';

/**
 * Whether the `c2pa` outcome in a delivered file's asset settings is a label signed with the test
 * certificate. An outcome with no `signer` is from a delivery made before the studio could sign
 * with the user's own certificate, so it was signed with the test certificate too (legacy
 * records).
 */
export function signedWithTestCertificate(c2pa: unknown): boolean {
  if (typeof c2pa !== 'object' || c2pa === null) return false;
  const outcome = c2pa as { status?: unknown; signer?: unknown };
  return outcome.status === 'applied' && outcome.signer !== 'own';
}
