export const LEGAL_DRAFT_BANNER_VISIBLE = true;

export const LEGAL_VERSIONS = {
  terms: "2026-12-06",
  privacy: "2026-12-06",
  artistAgreement: "2026-12-05",
  clientAgreement: "2026-12-06",
  refunds: "2026-12-06",
} as const;

export type LegalConsentVersions = {
  termsVersion: string;
  privacyVersion: string;
  artistAgreementVersion: string;
  clientAgreementVersion: string;
  adultConfirmed?: boolean;
};

export function currentLegalConsent(adultConfirmed: boolean): Required<LegalConsentVersions> {
  return {
    termsVersion: LEGAL_VERSIONS.terms,
    privacyVersion: LEGAL_VERSIONS.privacy,
    artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
    clientAgreementVersion: LEGAL_VERSIONS.clientAgreement,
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

export function needsClientLegalReaccept(
  consents: Partial<LegalConsentVersions> | null | undefined,
): boolean {
  return !consents
    || consents.termsVersion !== LEGAL_VERSIONS.terms
    || consents.privacyVersion !== LEGAL_VERSIONS.privacy
    || consents.clientAgreementVersion !== LEGAL_VERSIONS.clientAgreement
    || consents.adultConfirmed !== true;
}
