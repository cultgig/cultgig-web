export const LEGAL_DRAFT_BANNER_VISIBLE = true;

export const LEGAL_VERSIONS = {
  terms: "2026-12-05",
  privacy: "2026-12-05",
  artistAgreement: "2026-12-05",
} as const;

export type LegalConsentVersions = {
  termsVersion: string;
  privacyVersion: string;
  artistAgreementVersion: string;
  adultConfirmed?: boolean;
};

export function currentLegalConsent(adultConfirmed: boolean): Required<LegalConsentVersions> {
  return {
    termsVersion: LEGAL_VERSIONS.terms,
    privacyVersion: LEGAL_VERSIONS.privacy,
    artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
    adultConfirmed,
  };
}

export function needsArtistLegalReaccept(
  consents: Partial<LegalConsentVersions> | null | undefined,
): boolean {
  return !consents
    || consents.termsVersion !== LEGAL_VERSIONS.terms
    || consents.privacyVersion !== LEGAL_VERSIONS.privacy
    || consents.artistAgreementVersion !== LEGAL_VERSIONS.artistAgreement
    || consents.adultConfirmed !== true;
}
