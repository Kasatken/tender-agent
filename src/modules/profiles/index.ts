export type { ProfileRepository } from './application/ports.ts';
export { updateProfile } from './application/update-profile.ts';
export type {
  CompanyProfile,
  Credential,
  CredentialInput,
  CredentialKind,
  NmckRange,
  ProfileError,
  ProfileInput,
} from './domain/company-profile.ts';
export {
  createProfile,
  credentialKinds,
  isCredentialValidAt,
  profileToInput,
} from './domain/company-profile.ts';
